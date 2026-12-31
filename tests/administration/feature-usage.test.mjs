// Feature Usage (FT-0412): the list of figures, the answer of the database checked, zero and "not available" kept apart, filter, sorting and course, and the route.
// The counting itself: tests/db/features/feature-usage-database.mjs. Synthetic data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import { SOURCES } from '../../scripts/perf/feature-usage/sources.mjs'
import '../helpers/app/load-app-typescript.mjs'

const lab = globalThis.usageTest = {}
const stubs = {
  'server-only': 'export {}',
  '@/lib/admin-session.server': `export const adminReply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
    export const adminSession = async () => { if (globalThis.usageTest.broken) throw new Error('x'); return globalThis.usageTest.administrator
      ? { ok: true, supabase: { rpc: async (name, args) => { globalThis.usageTest.asked.push([name, args]); return globalThis.usageTest.answer } } } : { ok: false, response: adminReply({ error: 'no' }, 403) } }`,
}
registerHooks({ resolve(specifier, context, next) { return specifier in stubs ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}` } : next(specifier, context) } })
const { RECORDED, UNRECORDED, USAGE_CATEGORIES } = await import('../../lib/feature-usage/figures.ts')
const { PERIODS, SORTS, courseOf, featureUsageOf, monthWords, percent, readingOf, readingWords, usageRows } = await import('../../lib/feature-usage/usage.ts')
const { AVAILABLE_FEATURES } = await import('../../lib/feature-access.ts')
const { FEATURE_IDS } = await import('../../lib/features.ts')
const { DATA_TABS, dataTabFromSearch, dataTabHref } = await import('../../lib/data-management-tabs.ts')
const { GET } = await import('../../app/api/admin/feature-usage/route.ts')

const figure = (id) => RECORDED.find((one) => one.id === id)
/** An answer of the database with ten members, everything on, and nothing used; `change` puts figures into it. */
const answer = (change = {}, features = {}) => ({
  counted_at: '2026-12-31T18:00:00+00:00', members: 10, hidden: { journal: 2 },
  features: { ...Object.fromEntries(AVAILABLE_FEATURES.map((id) => [id, { audience: 'everyone', have: 10 }])), ...features },
  figures: { ...Object.fromEntries(RECORDED.map(({ id, dated }) => [id, { dated, all: [0, 0, 0], old: 0, ...(dated !== 'none' && { 30: [0, 0, 0], 90: [0, 0, 0], 365: [0, 0, 0] }), ...(dated === 'created' && { months: {} }) }])), ...change },
})
const JOURNAL = { dated: 'created', all: [5, 20, 5], 30: [2, 3, 2], 90: [4, 12, 4], 365: [5, 20, 5], months: { '2026-12': 3, '2026-10': 17 }, old: 0 }
const words = (usage, id, period = 'all') => readingWords(readingOf(usage, figure(id), period), figure(id), period)
beforeEach(() => { Object.assign(lab, { administrator: true, broken: false, asked: [], answer: { data: answer(), error: null } }) })

test('the list: the figures of the database and no others, each once, with a switch and a hidden name that exist, and an entry for every feature of Access Management', () => {
  assert.deepEqual(RECORDED.map(({ id, feature = null, hides = null, dated }) => [id, feature, hides, dated]).sort(), SOURCES.map(({ key, feature = null, hides = null, dated }) => [key, feature, hides, dated]).sort())
  const all = [...RECORDED, ...UNRECORDED]
  assert.equal(new Set(all.map(({ id }) => id)).size, all.length)
  assert.ok(all.every(({ category, feature }) => category in USAGE_CATEGORIES && (!feature || AVAILABLE_FEATURES.includes(feature))) && RECORDED.every(({ hides }) => !hides || FEATURE_IDS.includes(hides)))
  // Studio is made of its parts, which are counted by themselves.
  assert.deepEqual(AVAILABLE_FEATURES.filter((id) => id !== 'studio' && !all.some(({ feature }) => feature === id)), [])
})

test('zero is a counted number, and everything that is not known has a reason and no number', () => {
  const usage = featureUsageOf(answer({ journal_cards: JOURNAL }, { goals: { audience: 'nobody', have: 0 }, merch: { audience: 'selected', have: 0 } }))
  assert.equal(words(usage, 'journal_cards'), '5 of 10 members (50%) · 20 cards')
  assert.equal(words(usage, 'journal_cards', '30'), '2 of 10 members (20%) · 3 cards in the last 30 days')
  assert.equal(words(usage, 'bucket_list'), '0 of 10 members (0%) · 0 artists')
  assert.equal(words(usage, 'goals'), 'Not available. Turned off in Access Management')
  assert.equal(words(usage, 'merch'), 'Not available. No active member has it')
  assert.equal(words(usage, 'top_picks', '90'), 'Not available. No dates are kept, so only all time can be shown')
  assert.equal(words(usage, 'top_picks'), '0 of 10 members (0%) · 0 picks')
  for (const { id } of RECORDED) for (const period of PERIODS) {
    const reading = readingOf(usage, figure(id), period)
    assert.equal(reading.state === 'unavailable', !('members' in reading) && !('records' in reading), id)
  }
})

test('a figure that is missing, negative, cut or of another kind is unreadable and never a zero; an answer that is none is null', () => {
  for (const [name, broken] of Object.entries({
    missing: undefined, null: null, 'a text': 'x', negative: { ...JOURNAL, all: [-1, 0, 0] }, 'not whole': { ...JOURNAL, all: [1.5, 2, 1] }, 'more members than records': { ...JOURNAL, all: [5, 2, 5] },
    'more who have it than use it': { ...JOURNAL, all: [2, 5, 3] }, 'without a period': { ...JOURNAL, 90: undefined }, 'without months': { ...JOURNAL, months: undefined }, 'an odd month': { ...JOURNAL, months: { yesterday: 1 } }, 'other dates': { ...JOURNAL, dated: 'changed' },
  })) {
    const usage = featureUsageOf(answer({ journal_cards: broken }))
    assert.equal(usage.figures.journal_cards, null, name)
    assert.equal(words(usage, 'journal_cards'), 'Not available. Could not be read', name)
    assert.equal(words(usage, 'goals'), '0 of 10 members (0%) · 0 goals', 'the others stay')
  }
  assert.equal(words(featureUsageOf(answer({}, { journal: { audience: 'some', have: 3 } })), 'journal_cards'), 'Not available. Could not be read', 'who has it is not known')
  for (const none of [null, [], 'x', {}, { ...answer(), figures: null }, { ...answer(), members: -1 }]) assert.equal(featureUsageOf(none), null)
})

test('the share counts those who may use it; who used it and has it no more is said apart; badges have no share', () => {
  const usage = featureUsageOf(answer({ journal_cards: { ...JOURNAL, all: [5, 20, 2] }, badges_earned: { ...JOURNAL, all: [9, 80, 9] } }, { journal: { audience: 'selected', have: 4 } }))
  const reading = readingOf(usage, figure('journal_cards'), 'all')
  assert.deepEqual([reading.share, reading.former, reading.have], [0.5, 3, 4])
  assert.equal(words(usage, 'journal_cards'), '2 of 4 members (50%) · 20 cards')
  assert.equal(words(usage, 'badges_earned'), '9 members · 80 badges')
  const off = featureUsageOf(answer({ journal_cards: { ...JOURNAL, all: [5, 20, 0] } }, { journal: { audience: 'nobody', have: 0 } }))
  assert.equal(words(off, 'journal_cards'), 'Not available. Turned off in Access Management · 20 cards from before are kept')
  assert.deepEqual([0, 1 / 300, 0.004, 0.5, 299 / 300, 1].map(percent), ['0%', 'under 1%', 'under 1%', '50%', 'over 99%', '100%'], 'one member of many is not nobody')
  assert.equal(words(featureUsageOf(answer({ goals: { ...JOURNAL, all: [1, 1, 1] } })), 'goals'), '1 of 10 members (10%) · 1 goal', 'exact, also for one')
})

test('filter and sorting: zeros are among the counted, what is not available stands apart and never at an end of the order', () => {
  const usage = featureUsageOf(answer({ journal_cards: JOURNAL, goals: { ...JOURNAL, all: [6, 7, 6] }, ticket_stubs: { ...JOURNAL, all: [3, 14, 3] } }, { ticket_stubs: { audience: 'selected', have: 3 }, dream_festivals: { audience: 'nobody', have: 0 } }))
  const rows = (options) => usageRows(usage, { period: 'all', category: 'all', sort: 'most', ...options })
  assert.deepEqual(rows({}).counted.slice(0, 3).map(({ figure: { id } }) => id), ['goals', 'journal_cards', 'ticket_stubs'])
  assert.equal(rows({ sort: 'share' }).counted[0].figure.id, 'ticket_stubs')
  assert.equal(rows({ sort: 'share' }).counted.at(-1).figure.id, 'badges_earned', 'without a share')
  assert.equal(rows({ sort: 'least' }).counted.at(-1).figure.id, 'goals')
  for (const sort of SORTS) for (const period of PERIODS) for (const category of ['all', ...Object.keys(USAGE_CATEGORIES)]) {
    const { counted, missing } = rows({ sort, period, category })
    assert.equal(counted.length + missing.length, [...RECORDED, ...UNRECORDED].filter((one) => category === 'all' || one.category === category).length, 'nothing disappears')
    assert.ok(counted.every(({ reading }) => reading.state === 'counted') && missing.every(({ words: said }) => said.startsWith('Not available. ')))
  }
  const creative = rows({ category: 'creative' })
  assert.deepEqual(creative.missing.map(({ id }) => id), ['dream_festivals', 'replay', 'recap_card', 'profile_card', 'shared_pictures'])
  assert.match(creative.missing[1].words, /Never recorded/)
})

test('the course: twelve months, a zero only between or after records, nothing before the first, and none where dates do not tell it', () => {
  const usage = featureUsageOf(answer({ journal_cards: JOURNAL, merch: { ...JOURNAL, months: { '2024-05': 4, '2026-01': 1, '2025-12': 2 } } }))
  assert.deepEqual(courseOf(usage, 'journal_cards'), { months: [{ month: '2026-12', records: 3 }, { month: '2026-11', records: 0 }, { month: '2026-10', records: 17 }], earlier: 0 })
  const merch = courseOf(usage, 'merch')
  assert.deepEqual([merch.months.length, merch.months.at(-1), merch.earlier], [12, { month: '2026-01', records: 1 }, 6])
  assert.deepEqual(courseOf(usage, 'goals'), { months: [], earlier: 0 })
  assert.deepEqual([courseOf(usage, 'answers'), courseOf(usage, 'top_picks')], [null, null])
  assert.equal(monthWords('2026-12'), 'Dec 2026')
})

test('the route: only a full administrator, one question to the database, only figures this version knows, and no cause in an answer', async (t) => {
  lab.answer = { data: { ...answer({ journal_cards: JOURNAL, later_feature: { dated: 'created', all: [1, 1, 1] } }), who: ['Mia'] }, error: null }
  const response = await GET(), body = await response.json()
  assert.deepEqual([response.status, response.headers.get('cache-control'), lab.asked], [200, 'no-store', [['admin_feature_usage', undefined]]])
  assert.deepEqual(body.figures.journal_cards, { periods: { all: [5, 20, 5], 365: [5, 20, 5], 90: [4, 12, 4], 30: [2, 3, 2] }, months: JOURNAL.months, old: 0 })
  assert.doesNotMatch(JSON.stringify(body), /Mia|later_feature/)
  t.mock.method(console, 'error', () => {})
  const status = async (change) => { Object.assign(lab, { administrator: true, broken: false }, change); const r = await GET(); return [r.status, Object.keys(await r.json()).join()] }
  assert.deepEqual(await status({ answer: { data: null, error: { code: '42501', message: 'secret' } } }), [403, 'error'])
  assert.deepEqual(await status({ answer: { data: null, error: { code: '57014' } } }), [500, 'error'])
  assert.deepEqual(await status({ answer: { data: {}, error: null } }), [500, 'error'])
  assert.deepEqual(await status({ broken: true }), [500, 'error'])
  lab.asked = []
  assert.deepEqual([await status({ administrator: false }), lab.asked], [[403, 'error'], []])
})

test('the view is part of the address, and the catalog is the plain one', () => {
  assert.deepEqual([null, 'usage', 'x'].map(dataTabFromSearch), ['catalog', 'usage', 'catalog'])
  assert.deepEqual(DATA_TABS.map((tab) => dataTabHref(tab, new URLSearchParams('a=1&tab=usage'))), ['/profile/settings/admin/data?a=1', '/profile/settings/admin/data?a=1&tab=usage'])
})
