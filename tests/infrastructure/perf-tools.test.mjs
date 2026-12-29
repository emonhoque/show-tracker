// The measuring tools of scripts/perf that judge and compare: a wrong verdict would send somebody to repair what is not broken, or hide what is.
// Nothing is measured here; all figures are invented.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { bundles } from '../../scripts/perf/bundles.mjs'
import { compare, figures, openCheckpoint, report, verdict, WORDS } from '../../scripts/perf/compare.mjs'
import { slopeOf } from '../../scripts/perf/results.mjs'
import { nameOf, pages, reads } from '../../scripts/perf/addresses.mjs'

const root = new URL('../../', import.meta.url)
const thresholds = JSON.parse(readFileSync(new URL('scripts/perf/thresholds.json', root), 'utf8'))
const LIMITS = { calls: { share: 0, least: 1 }, ms: { share: 0.15, least: 20, time: true }, kb: { share: 0.01, least: 1 } }

const checkpoint = (label, { ms = 100, calls = 4, kb = 200, computer = {}, counts = { shows: 962 }, font = 'satoshi', browser = 'not measured' } = {}) => ({
  facts: { label, at: '2026-12-28T12:00:00.000Z', build: { version: '9.9.9', commit: 'abcdef0123456789', changed: 0, font }, data: { counts }, browser,
    computer: { processor: 'Fixture', cores: 4, system: 'linux 1', node: 'v24', ...computer }, stack: { postgres: 'a', postgrest: 'b', auth: 'c' }, settings: { delayMs: 40, farDelayMs: 150 } },
  bundles: { shared: { brotli: 100 }, total: { brotli: 1000, cssBrotli: 50 }, routes: { '/shows': { first: kb } } },
  endpoints: { out: { ordinary: { '/api/badges': { status: 200, ms, calls, rounds: 2, again: 0, wireKb: 3, readKb: 5, db: 20, cpu: 10 }, '/api/broken': { status: 500, ms: 1, calls: 1 } } } },
  far: null, soak: null, pages: {}, memory: null,
})

test('a difference counts only when it passes both limits, and a time only under the same conditions', () => {
  assert.equal(verdict('ms', 100, 114, LIMITS, true), 'same', 'less than the share')
  assert.equal(verdict('ms', 20, 30, LIMITS, true), 'same', 'half as much again, but only 10 ms')
  assert.equal(verdict('ms', 100, 130, LIMITS, true), 'worse')
  assert.equal(verdict('ms', 130, 100, LIMITS, true), 'better')
  assert.equal(verdict('ms', 100, 500, LIMITS, false), 'shown', 'another computer: no verdict on a time')
  assert.equal(verdict('calls', 4, 5, LIMITS, false), 'worse', 'a count is a count on any computer')
  assert.equal(verdict('calls', 0, 1, LIMITS, false), 'worse', 'from nothing')
  assert.equal(verdict('unknown', 1, 9, LIMITS, true), 'shown')
})

test('two checkpoints: what is worse, what appeared, and why times are left out', () => {
  const same = compare(checkpoint('a'), checkpoint('b', { ms: 160, calls: 5 }), LIMITS)
  assert.ok(same.comparableTimes)
  assert.deepEqual(same.rows.filter((row) => row.verdict === 'worse').map((row) => row.measure).sort(), ['calls', 'ms'])
  const other = compare(checkpoint('a'), checkpoint('b', { ms: 900, computer: { processor: 'Another' } }), LIMITS)
  assert.equal(other.comparableTimes, false)
  assert.match(other.differences.join(), /Fixture \/ Another/)
  assert.equal(other.rows.filter((row) => row.verdict === 'worse').length, 0)
  assert.equal(compare(checkpoint('a'), checkpoint('b', { counts: { shows: 5 } }), LIMITS).sameData, false)
  assert.match(compare(checkpoint('a'), checkpoint('b', { font: 'stand-in' }), LIMITS).differences.join(), /browser figures cannot be compared/)
  assert.ok(!figures(checkpoint('a')).some(([, name]) => name === '/api/broken'), 'a failed answer is no figure')
  const text = report(checkpoint('a'), checkpoint('b', { ms: 160 }), compare(checkpoint('a'), checkpoint('b', { ms: 160 }), LIMITS), false)
  assert.match(text, /## Worse/)
  assert.match(text, /\/api\/badges \| ms \| 100 \| 160 \| \+60 \(\+60 %\)/)
  assert.match(text, /Browser figures were not measured for a and b/)
})

test('every measure that is judged has a name and limits that come from runs', () => {
  assert.deepEqual(Object.keys(thresholds.measures).filter((measure) => !(measure in WORDS)), [])
  for (const [measure, limit] of Object.entries(thresholds.measures)) assert.ok(limit.share >= 0 && limit.least > 0, measure)
  assert.ok(thresholds.from.length > 0)
})

test('memory: what is filled once is no leak, what keeps climbing is', () => {
  const points = (heap) => heap.map((value, index) => ({ requests: index * 100, heap: value }))
  assert.equal(slopeOf(points([50, 90, 100, 100, 100, 100, 100, 100])), 0)
  assert.equal(slopeOf(points([50, 60, 70, 80, 90, 100, 110, 120])), 100)
  assert.equal(slopeOf([{ requests: 0, heap: 5 }]), 0)
})

test('bundles are read from a finished build: what every page shares, and what a route adds', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'perf-build-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  assert.throws(() => bundles(folder), /No finished build/)
  const chunks = join(folder, '.next/static/chunks')
  mkdirSync(chunks, { recursive: true }); mkdirSync(join(folder, '.next/diagnostics'))
  // Text that does not compress, so that sizes stay in proportion.
  const noise = (length, seed) => { let text = ''; for (let i = 0; text.length < length; i++) text += createHash('sha256').update(`${seed}:${i}`).digest('base64'); return text.slice(0, length) }
  writeFileSync(join(chunks, 'shared.js'), noise(20000, 1)); writeFileSync(join(chunks, 'shows.js'), noise(5000, 7)); writeFileSync(join(chunks, 'style.css'), 'a{color:red}')
  const file = (name) => `.next/static/chunks/${name}`
  writeFileSync(join(folder, '.next/diagnostics/route-bundle-stats.json'), JSON.stringify([
    { route: '/terms', firstLoadChunkPaths: [file('shared.js')] }, { route: '/shows', firstLoadChunkPaths: [file('shared.js'), file('shows.js')] }, { route: '/dev/ui-kit', firstLoadChunkPaths: [file('shows.js')] }]))
  const result = bundles(folder)
  assert.deepEqual(Object.keys(result.routes), ['/shows', '/terms'], 'development pages are left out')
  assert.equal(result.shared.files, 1)
  assert.equal(result.routes['/terms'].own, 0)
  assert.ok(result.routes['/shows'].own > 1 && result.routes['/shows'].first > result.routes['/terms'].first)
  assert.equal(result.total.scripts, 2)
})

test('addresses keep one name from seed to seed, and the large catalogue adds its own', () => {
  const entity = (n) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, slug: `s${n}` })
  const bench = { show: entity(1), past: entity(2), festivalDay: entity(3), festival: entity(4), group: entity(5), venue: entity(6), artist: entity(7) }
  const names = reads(bench).map((address) => nameOf(address, bench))
  assert.equal(new Set(names).size, names.length, 'no two addresses share a name')
  assert.ok(!names.some((name) => /\d{4}|[0-9a-f]{8}-/.test(name)), 'no id and no date in a name')
  const big = { ...bench, big: { festival: entity(8), festivalDay: entity(9) } }
  assert.equal(new Set(reads(big).map((address) => nameOf(address, big))).size, reads(big).length)
  assert.ok('big festival' in pages(big) && !('big festival' in pages(bench)))
})

test('a checkpoint that is not there is named', () => assert.throws(() => openCheckpoint('no-such-checkpoint'), /No checkpoint in/))
