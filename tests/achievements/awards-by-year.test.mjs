// FT-0199: earned awards under the year they were achieved. Synthetic awards only; no database.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { awardsByYear } = await import('../../lib/achievements/present.ts')

let n = 0
const award = (name, { scopeYear = null, achievedOn = null, recordedAt = '2026-12-01T12:00:00Z', tier = null, secret = null } = {}) =>
  ({ id: `${name}|${scopeYear ?? ''}|${n++}`, key: name, scopeYear, recordedAt, achievedOn, evidence: null, origin: null, lineage: name,
    concept: name, name, description: name, category: 'shows', scope: scopeYear ? 'year' : 'lifetime', tier, superseded: false, secret })

test('awards sit under their achieved year, newest year first, and a recorded date never decides the year', () => {
  const groups = awardsByYear([
    award('A', { achievedOn: '2024-03-09', recordedAt: '2026-12-01T12:00:00Z' }),   // recorded late (a back-fill), achieved in 2024
    award('B', { achievedOn: '2026-05-01' }),
    award('C', { scopeYear: 2025 }),                                                  // a yearly edition: its edition year
    award('D', { achievedOn: '2024-12-31' }),
  ])
  assert.deepEqual(groups.map(g => g.year), [2026, 2025, 2024])
  assert.deepEqual(groups[2].awards.map(a => a.name).sort(), ['A', 'D'])
})

test('an award with no known date is listed last, not placed by when it was recorded', () => {
  const groups = awardsByYear([award('Old', { recordedAt: '2027-01-02T00:00:00Z' }), award('New', { achievedOn: '2025-02-02' })])
  assert.deepEqual(groups.map(g => g.year), [2025, null])
  assert.deepEqual(groups[1].awards.map(a => a.name), ['Old'])
})

test('within a year only the highest tier of a track is listed; an empty list gives no groups', () => {
  const tier = (t) => ({ track: 'shows', tier: t, threshold: t * 10 })
  const groups = awardsByYear([award('T1', { achievedOn: '2025-01-01', tier: tier(1) }), award('T2', { achievedOn: '2025-06-01', tier: tier(2) }), award('Other', { achievedOn: '2025-02-01' })])
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].awards.map(a => a.name).sort(), ['Other', 'T2'])
  assert.deepEqual(awardsByYear([]), [])
})

test('the page adds Year earned as one more chip in the existing Category group, with Category the default', () => {
  const page = readFileSync(new URL('../../app/profile/badges/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /useState<AchievementCategory \| 'all' \| 'year'>\('all'\)/, 'the default stays all categories')
  assert.match(page, /<FilterChip selected=\{category === 'year'\}[\s\S]{0,60}Year earned<\/FilterChip>/)
  assert.doesNotMatch(page, /Group by|By year earned/, 'no second prominent control')
  assert.match(page, /Date not known/)
})
