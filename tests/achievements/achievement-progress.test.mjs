// Per-achievement progress on the Badges page: which achievements measure progress, what a locked, started, earned or
// previously earned yearly achievement shows, that it is only ever one achievement's own count (no share of the
// collection), and that nothing a member has not unlocked reaches the browser. Synthetic fixtures only.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  '@/components/PressLink': `import { createElement } from ${reactUrl}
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

// The DOM exists before any component (and so react-dom) is loaded: react-dom reads it when it is first imported.
const { window } = installDom()
const matchMedia = (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
window.matchMedia = matchMedia
// Radix dispatches CustomEvent and FocusEvent: they must be jsdom's, not Node's.
for (const [key, value] of Object.entries({
  matchMedia, DocumentFragment: window.DocumentFragment, CustomEvent: window.CustomEvent, FocusEvent: window.FocusEvent,
  MouseEvent: window.MouseEvent, NodeFilter: window.NodeFilter, requestAnimationFrame: (cb) => setTimeout(cb, 0), cancelAnimationFrame: (id) => clearTimeout(id),
})) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })

const { ACTIVE_DEFINITIONS } = await import('../../lib/achievements/catalogue.ts')
const present = await import('../../lib/achievements/present.ts')
const { progressFigures, qualifications, longestRunEndingIn, mostShowsInAWeekEndingIn } = await import('../../lib/achievements/rules.ts')
const { Cabinet } = await import('../../components/achievements/Cabinet.tsx')
const { CollectionHeader } = await import('../../components/achievements/CollectionHeader.tsx')
const { AchievementProgress } = await import('../../components/achievements/AchievementProgress.tsx')
const { AchievementDetail } = await import('../../components/achievements/AchievementDetail.tsx')

const row = (badge_key, scope_year = null) => ({ badge_key, scope_year, unlocked_at: '2026-05-01T12:00:00Z', metadata: null })
const NONE = {
  shows: 0, artists: 0, venues: 0, cities: 0, countries: 0, bestPair: 0, crew: 0, bestArtist: 0, merchItems: 0, signedItems: 0, merchArtists: 0,
  year: { year: 2026, shows: 0, bestArtist: 0, headliners: 0, localShows: 0, bestVenue: 0, cities: 0, bestCity: 0, weekendShows: 0, months: 0, members: 0, monthRun: 0, dateRun: 0, weekShows: 0 },
}
const figures = (patch = {}, year = {}) => ({ ...NONE, ...patch, year: { ...NONE.year, ...year } })
const view = (id, awards = [], f = figures()) => present.conceptViews(present.toAwards(awards), f).find((concept) => concept.id === id)

/** Earned or not: a single event, a count of at most one or two, or a count of other members' choices. */
const SINGLE_EVENT = [
  'then_and_now', 'moved_up', 'festival_debut', 'festival_finisher', 'on_the_road', 'back_to_back_v2',
  'night_owl', 'early_bird_v2', 'doubleheader', 'new_years_eve', 'solo_adventurer', 'squad_goals',
  'merch_limited', 'merch_custom', 'show_tracker_expert',
]
/** The streaks that count something: months, nights or shows in a row. */
const STREAKS = ['monthly_streak_3', 'marathon', 'three_in_a_week_v2']

test('49 achievements measure their own progress (the 46 counts and the 3 streaks) and the other 15 are earned or not', () => {
  const measured = ACTIVE_DEFINITIONS.filter((d) => d.progress !== 'none').map((d) => d.key)
  assert.equal(measured.length, 49)
  assert.ok(STREAKS.every((key) => measured.includes(key)))
  assert.deepEqual(ACTIVE_DEFINITIONS.filter((d) => d.progress === 'none').map((d) => d.key).sort(), [...SINGLE_EVENT].sort())
  const views = present.conceptViews([], figures())
  for (const concept of views) {
    const key = concept.kind === 'track' ? concept.tiers[0].key : concept.artworkKey
    const expected = ACTIVE_DEFINITIONS.find((d) => d.key === key).progress !== 'none'
    assert.equal(concept.progress !== null, expected, `${concept.id} ${expected ? 'has' : 'has no'} progress`)
  }
})

test('a locked track shows only its next tier: the count toward the threshold of the first unearned tier', () => {
  const track = view('show_attendance', [row('first_show'), row('shows_5')], figures({ shows: 7 }))
  assert.deepEqual(track.progress, { current: 7, threshold: 10, text: '7 of 10 shows' })
  assert.deepEqual(track.tiers.map((t) => t.progress?.text ?? null),
    [null, null, '7 of 10 shows', '7 of 25 shows', '7 of 50 shows', '7 of 100 shows', '7 of 250 shows'],
    'every locked tier states its threshold with the count; the first is the next tier')
  const finished = view('show_attendance', ACTIVE_DEFINITIONS.filter((d) => d.tier?.track === 'show_attendance').map((d) => row(d.key)), figures({ shows: 300 }))
  assert.equal(finished.progress, null, 'a finished track has nothing left to measure')
})

test('progress never exceeds its threshold in words, and is one achievement count, never a share of the collection', () => {
  const over = view('show_attendance', [row('first_show')], figures({ shows: 400 }))
  assert.equal(over.progress.text, '5 of 5 shows', 'the words never exceed the threshold (an award still being evaluated)')
  const all = present.conceptViews(present.toAwards([row('first_show'), row('yearly_warrior', 2026)]), figures({ shows: 3 }, { shows: 4 }))
  const json = JSON.stringify(all)
  assert.ok(!json.includes('%') && !/percent/i.test(json), 'no percentage anywhere in the concept cards')
  assert.ok(all.every((c) => c.progress === null || (c.progress.threshold > 0 && typeof c.progress.text === 'string')))
})

test('a yearly achievement shows this year\'s count until this year\'s edition is earned, then none; a lifetime one stops when earned', () => {
  const f = figures({}, { shows: 7 })
  assert.deepEqual(view('yearly_warrior', [], f).progress, { current: 7, threshold: 12, text: '7 of 12 shows this year' })
  assert.deepEqual(view('yearly_warrior', [row('yearly_warrior', 2025)], f).progress, { current: 7, threshold: 12, text: '7 of 12 shows this year' },
    'earned last year, so this year is still to earn')
  assert.equal(view('yearly_warrior', [row('yearly_warrior', 2026)], f).progress, null)
  assert.equal(view('artist_devotee', [row('artist_devotee')], figures({ bestArtist: 3 })).progress, null)
  assert.deepEqual(view('artist_devotee', [], figures({ bestArtist: 3 })).progress, { current: 3, threshold: 5, text: '3 of 5 shows with one artist' })
  assert.deepEqual(view('twelve_months', [], figures({}, { months: 7 })).progress, { current: 7, threshold: 12, text: '7 of 12 months this year' })
})

test('no figures (an evaluation that read no records) means no progress anywhere, not zeros', () => {
  assert.ok(present.conceptViews([], null).every((c) => c.progress === null))
})

test('Next up offers only started, unfinished, measured achievements and never a single-event or locked secret one', () => {
  const f = figures({ shows: 9, bestArtist: 4, crew: 2 }, { shows: 11, months: 3, weekendShows: 4 })
  const items = present.closestToEarning(present.conceptViews(present.toAwards([row('first_show')]), f), 50)
  assert.ok(items.length > 3)
  for (const item of items) {
    assert.ok(item.progress.current > 0 && item.progress.current < item.progress.threshold)
    assert.ok(!SINGLE_EVENT.includes(item.concept.artworkKey) || item.concept.kind === 'track')
  }
  assert.deepEqual(items.map((i) => i.concept.id).filter((id, index, all) => all.indexOf(id) !== index), [], 'one entry per achievement')
})

test('what the browser receives about progress contains only counts of the member\'s own records, no hidden achievement', () => {
  // A locked secret has a definition in the database and nothing here: its stored row is absent, so nothing names it.
  const secrets = new Map([['secret_fixture_hidden', { kind: 'artist', name: 'Hidden Fixture Name', description: 'Hidden fixture description.', scope: 'lifetime' }]])
  const awards = present.toAwards([row('first_show'), row('secret_unearned_fx')], secrets)
  const concepts = present.conceptViews(awards, figures({ shows: 2 }))
  const next = present.closestToEarning(concepts, 5)
  const sent = JSON.stringify({ concepts, next, totals: present.collectionTotals(awards), recent: present.recentAwards(awards, 8) })
  for (const leaked of ['secret_', 'Hidden Fixture', 'Hidden fixture', 'spotify']) assert.ok(!sent.includes(leaked), leaked)
  assert.ok(Object.values(progressFigures({ userId: 'u', shows: [], groups: new Map(), merch: [] }, 2026)).every((v) => typeof v === 'number' || typeof v === 'object'))
  const flat = JSON.stringify(progressFigures({ userId: 'u', shows: [], groups: new Map(), merch: [], secrets: [{ key: 'secret_fixture_hidden', spotifyId: 'spFx', scope: 'lifetime' }] }, 2026))
  assert.ok(!flat.includes('secret') && !flat.includes('spFx'), 'the progress figures are numbers only')
  assert.deepEqual(Object.keys(JSON.parse(flat)).sort(),
    ['artists', 'bestArtist', 'bestPair', 'cities', 'countries', 'crew', 'merchArtists', 'merchItems', 'shows', 'signedItems', 'venues', 'year'])
})

test('the own-achievements route sends hidden secrets as one anonymous count and reads no definition itself', () => {
  const route = readFileSync(new URL('../../app/api/badges/route.ts', import.meta.url), 'utf8')
  assert.match(route, /hidden: secretsHidden/)
  assert.doesNotMatch(route, /fetchSecretArtistBadges|secret_badge_definitions|spotify/i)
  assert.match(route, /concepts: conceptViews\(awards, details\.figures[,)]/)
})

const markup = (element) => renderToStaticMarkup(element)

test('the cabinet and Nearly there each show the count in words, with a ring that assistive technology skips', () => {
  const f = figures({ shows: 7 }, { shows: 7 })
  const awards = present.toAwards([row('first_show'), row('shows_5')])
  const concepts = present.conceptViews(awards, f)
  const noop = () => {}
  const cabinet = markup(createElement(Cabinet, {
    by: 'kind', query: '', status: 'all', concepts, secrets: { earned: [], hidden: 2 }, awards, newIds: new Set(), open: 'milestones',
    onOpen: noop, onConcept: noop, onAward: noop, arriving: null, onArrived: noop,
  }))
  assert.match(cabinet, /7 of 12 shows this year/)
  assert.match(cabinet, /7 of 10 shows to Double Digits/, 'a track says what its next tier needs')
  const rings = [...cabinet.matchAll(/<svg class="cab-ring"[^>]*>/g)]
  assert.equal(rings.length, 2, 'only the next tier and the started yearly achievement have a ring')
  assert.ok(rings.every(([ring]) => ring.includes('aria-hidden="true"')))
  assert.match(cabinet, /stroke-dasharray:70\.00 100/, '7 of 10 fills seven tenths')
  assert.match(cabinet, /stroke-dasharray:58\.33 100/)
  const totals = present.collectionTotals(awards)
  const next = present.closestToEarning(concepts, 1)[0]
  const header = (props) => markup(createElement(CollectionHeader, { totals, latest: null, next: null, onLatest: noop, onNext: noop, ...props }))
  assert.match(header({ next }), /Nearly there[\s\S]*of \d+/)
  assert.doesNotMatch(header({}), /Nearly there|Recently earned/, 'nothing started and nothing earned: no empty highlight')
})

// ---- Streaks: the count is the number the rules award on -------------------------------------------------------------

const ME = 'u-me'
let n = 0
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const show = (date, extra = {}) => ({
  id: id(), startsAt: `${date}T23:00:00Z`, date, time: '20:00', venueKey: null, venueId: null, cityKey: null,
  groupId: null, groupType: null, artists: [], going: new Set([ME]), ...extra,
})
const input = (dates) => ({ userId: ME, shows: dates.map((date) => show(date)), groups: new Map(), merch: [] })
const yearFigures = (dates, year = 2026) => progressFigures(input(dates), year).year
const earnedYears = (dates, key) => qualifications(input(dates)).filter((q) => q.key === key).map((q) => q.scopeYear)

test('run helpers: consecutive values, gaps, duplicates and the year a run ends in', () => {
  assert.equal(longestRunEndingIn([], () => true), 0)
  assert.equal(longestRunEndingIn([5], () => true), 1)
  assert.equal(longestRunEndingIn([1, 2, 3, 5, 6], () => true), 3)
  assert.equal(longestRunEndingIn([3, 1, 2, 2, 2], () => true), 3, 'unordered and repeated values')
  assert.equal(longestRunEndingIn([1, 2, 3, 7], (v) => v >= 7), 1, 'only a run that ends in range counts')
  assert.equal(longestRunEndingIn([1, 2, 3, 4], (v) => v <= 2), 2, 'a run is measured at the element that ends in range')
  assert.equal(mostShowsInAWeekEndingIn([], 2026), 0)
  const shows = ['2026-03-01', '2026-03-01', '2026-03-07', '2026-03-08'].map((date) => ({ date }))
  assert.equal(mostShowsInAWeekEndingIn(shows, 2026), 3, 'two on one date and one six days later fit seven dates; the eighth does not')
  assert.equal(mostShowsInAWeekEndingIn(shows, 2025), 0)
})

test('On a Roll counts consecutive months ending this year, across December, and reaches 3 exactly when the edition is earned', () => {
  assert.equal(yearFigures(['2026-02-10', '2026-03-10']).monthRun, 2)
  assert.equal(yearFigures(['2026-02-10', '2026-04-10']).monthRun, 1, 'a missed month ends the run')
  assert.equal(yearFigures(['2025-11-10', '2025-12-10', '2026-01-10']).monthRun, 3, 'a run begun last year counts when it ends this year')
  assert.deepEqual(earnedYears(['2025-11-10', '2025-12-10', '2026-01-10'], 'monthly_streak_3'), [2026])
  assert.equal(yearFigures(['2025-10-10', '2025-11-10', '2025-12-10']).monthRun, 0, 'a run that ended last year is not this year\'s')
  assert.equal(yearFigures(['2026-02-01', '2026-02-20', '2026-02-28']).monthRun, 1, 'several shows in a month are one month')
})

test('Marathon counts consecutive Eastern dates and Three-Peat distinct shows within seven dates', () => {
  assert.equal(yearFigures(['2026-05-01', '2026-05-02']).dateRun, 2)
  assert.equal(yearFigures(['2026-05-01', '2026-05-01', '2026-05-03']).dateRun, 1, 'two shows one date, then a gap')
  assert.equal(yearFigures(['2025-12-30', '2025-12-31', '2026-01-01']).dateRun, 3)
  assert.deepEqual(earnedYears(['2025-12-30', '2025-12-31', '2026-01-01'], 'marathon'), [2026])
  assert.equal(yearFigures(['2026-05-01', '2026-05-07']).weekShows, 2)
  assert.equal(yearFigures(['2026-05-01', '2026-05-08']).weekShows, 1, 'the eighth date is outside the week')
  assert.equal(yearFigures(['2026-05-01', '2026-05-01', '2026-05-02']).weekShows, 3, 'three shows, two on one date, count')
  assert.deepEqual(earnedYears(['2026-05-01', '2026-05-01', '2026-05-02'], 'three_in_a_week_v2'), [2026])
})

test('each streak figure reaches its threshold exactly when the rules credit the year, for many generated histories', () => {
  let seed = 7
  const next = (limit) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit
  const rules = { monthly_streak_3: 'monthRun', marathon: 'dateRun', three_in_a_week_v2: 'weekShows' }
  for (let round = 0; round < 150; round++) {
    const dates = Array.from({ length: next(14) }, () => {
      const date = new Date(Date.UTC(2025, 10, 1 + next(180)))
      return date.toISOString().slice(0, 10)
    })
    for (const year of [2025, 2026]) {
      const figures = yearFigures(dates, year)
      for (const [key, field] of Object.entries(rules)) {
        assert.equal(figures[field] >= 3, earnedYears(dates, key).includes(year), `${key} ${year} for ${dates.join(' ')}`)
      }
    }
  }
})

test('a streak shows nothing in its place until it has begun, and 0 of 3 on the detail', () => {
  const none = view('marathon', [], figures())
  assert.deepEqual(none.progress, { current: 0, threshold: 3, text: '0 of 3 nights in a row this year' })
  const html = (surface, concept) => renderToStaticMarkup(createElement(AchievementProgress, { progress: concept.progress, surface }))
  assert.equal(html('place', none), '', 'a place with nothing done stays quiet')
  assert.match(html('detail', none), /0 of 3 nights in a row this year/)
  const started = view('marathon', [], figures({}, { dateRun: 2 }))
  assert.match(html('place', started), /2 of 3 nights in a row this year/)
  assert.match(html('detail', started), /width:66\.6/)
  assert.doesNotMatch(html('place', started) + html('detail', started), /%</, 'no percentage is written out')
  assert.equal(view('marathon', [row('marathon', 2026)], figures({}, { dateRun: 3 })).progress, null, 'earned this year: nothing left to count')
  assert.equal(view('marathon', [row('marathon', 2025)], figures({}, { dateRun: 1 })).progress.current, 1, 'earned last year: this year starts again')
})

test('Next up can offer a streak that has begun and the fourteen earned-or-not achievements never appear', () => {
  const f = figures({}, { monthRun: 2, dateRun: 2, weekShows: 2 })
  const items = present.closestToEarning(present.conceptViews([], f), 50)
  assert.deepEqual(items.map((i) => i.concept.id).sort(), ['marathon', 'monthly_streak_3', 'three_in_a_week'].sort())
  assert.ok(items.every((i) => !SINGLE_EVENT.includes(i.concept.artworkKey)))
})

test('the detail of a yearly achievement says it counts this year only; a lifetime one does not', async () => {
  const concept = (id, awards, f) => view(id, awards, f)
  const host = document.createElement('div')
  document.body.append(host)
  const { createRoot } = await import('react-dom/client') // after the DOM exists: react-dom reads it when loaded
  const root = createRoot(host)
  const render = async (subject) => {
    await act(async () => root.render(createElement(AchievementDetail, { subject: { kind: 'concept', concept: subject }, evidence: {}, qualifying: {}, onClose() {} })))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
    return document.body.textContent
  }
  const yearly = await render(concept('marathon', [], figures({}, { dateRun: 1 })))
  assert.match(yearly, /Counts this year only\. It starts again on January 1\./)
  assert.match(yearly, /1 of 3 nights in a row this year/)
  const lifetime = await render(concept('artist_devotee', [], figures({ bestArtist: 0 })))
  assert.match(lifetime, /0 of 5 shows with one artist/, 'the detail shows 0 of N')
  assert.doesNotMatch(lifetime, /starts again on January 1/)
  const track = await render(concept('show_attendance', [row('first_show')], figures({ shows: 3 })))
  assert.match(track, /Debut/, 'a track opens on its highest earned tier')
  // Every tier is one of the choices, named with its state and what it still needs; choosing one shows its requirement and progress.
  const tiers = [...document.querySelectorAll('.cab-choose-tier button')]
  assert.deepEqual(tiers.map((tier) => tier.getAttribute('aria-label').replace(/^[^,]+, /, '')),
    ['earned', ...['3 of 5 shows', '3 of 10 shows', '3 of 25 shows', '3 of 50 shows', '3 of 100 shows', '3 of 250 shows'].map((count) => `not earned, ${count}`)])
  await act(async () => tiers[2].dispatchEvent(new window.MouseEvent('click', { bubbles: true })))
  assert.match(document.body.textContent, /Double Digits[\s\S]*3 of 10 shows/)
  await act(async () => root.unmount())
  host.remove()
})

test('progress belongs to the member: community profile entries and member routes carry none of it', () => {
  const entries = present.profileEntries(present.toAwards([row('first_show'), row('yearly_warrior', 2026), row('marathon', 2026)]))
  assert.ok(entries.length === 3)
  for (const entry of entries) assert.deepEqual(Object.keys(entry).filter((key) => /progress|figure|current|threshold/i.test(key)), [])
  assert.doesNotMatch(JSON.stringify(entries), /\bof \d+\b/)
  for (const file of ['app/api/members/[id]/badges/route.ts', 'app/member/[id]/page.tsx', 'lib/community-profile.ts']) {
    const path = new URL(`../../${file}`, import.meta.url)
    if (existsSync(path)) assert.doesNotMatch(readFileSync(path, 'utf8'), /conceptViews|progressFigures|closestToEarning/, file)
  }
})
