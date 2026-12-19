// The texts members copy: lineup, set times, festival plan, venue address; and that every copy goes through one path.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { formatLineupAsText } = await import('../../lib/show-share.ts')
const { formatScheduleText, formatPlanText } = await import('../../lib/companion/copy.ts')
const { placeText } = await import('../../lib/maps.ts')

const show = {
  title: 'Night One', date_time: '2026-12-20T01:00:00Z', time_local: '20:00', venue: 'Harbor Hall', city: 'Boston',
  show_artists: [
    { artist: 'Headline', position: 'Headliner' }, { artist: 'Co-Head', position: 'Headliner' },
    { artist: 'Opener', position: 'Support' }, { artist: 'Home Act', position: 'Local' },
  ],
}

test('the lineup text separates headliners, support and local support', () => {
  const text = formatLineupAsText(show)
  assert.match(text, /^Night One\n/)
  assert.match(text, /Headliners:\n {2}• Headline\n {2}• Co-Head/)
  assert.match(text, /Support:\n {2}• Opener/)
  assert.match(text, /Local support:\n {2}• Home Act/)
  assert.equal(formatLineupAsText({ ...show, show_artists: [{ artist: 'Solo', position: 'Headliner' }] }).includes('Headliner:\n  • Solo'), true)
  assert.equal(formatLineupAsText({ ...show, show_artists: [] }), null)
})

test('a back-to-back set is one line', () => {
  const text = formatLineupAsText({ ...show, show_artists: [
    { artist: 'Alpha', position: 'Headliner', b2b_group: 1 }, { artist: 'Beta', position: 'Headliner', b2b_group: 1 },
  ] })
  assert.match(text, /• Alpha b2b Beta/)
})

const items = [
  { id: 'd', kind: 'doors', label: 'Doors', stage: null, starts_at: '2026-12-20T00:00:00Z', ends_at: null },
  { id: 's2', kind: 'set', label: 'Late Act', stage: 'Main', starts_at: '2026-12-20T02:30:00Z', ends_at: null },
  { id: 's1', kind: 'set', label: 'Early Act', stage: 'Main', starts_at: '2026-12-20T01:00:00Z', ends_at: '2026-12-20T01:45:00Z' },
]

test('set times are copied in time order, in the show time zone, with no invented ends', () => {
  const text = formatScheduleText({ title: 'Night One', start: '2026-12-20T01:00:00Z', items })
  assert.equal(text, 'Night One · Sat, Dec 19\n\nDoors 7:00 PM\n8:00 PM – 8:45 PM  Early Act (Main)\n9:30 PM  Late Act (Main)')
  assert.equal(formatScheduleText({ title: 'x', start: '2026-12-20T01:00:00Z', items: [] }), null)
})

test('a festival plan lists only the picked sets, day by day, and is null with none', () => {
  const days = [{ start: '2026-12-20T01:00:00Z', items }, { start: '2026-12-21T01:00:00Z', items: [] }]
  assert.equal(formatPlanText({ festival: 'Fest', days, picks: new Set(['s1']) }), 'My Fest plan\n\nSat, Dec 19\n8:00 PM – 8:45 PM  Early Act (Main)')
  assert.equal(formatPlanText({ festival: 'Fest', days, picks: new Set() }), null)
  // The doors are never a pick, even if one is stored.
  assert.equal(formatPlanText({ festival: 'Fest', days, picks: new Set(['d']) }), null)
})

test('a venue address copies as name, street and city, each once', () => {
  assert.equal(placeText({ name: 'Harbor Hall', address: '1 Pier Rd', city: 'Boston' }), 'Harbor Hall, 1 Pier Rd, Boston')
  assert.equal(placeText({ name: 'Boston', address: null, city: 'Boston' }), 'Boston')
})

test('every clipboard write goes through the one helper and its confirmation', () => {
  const offenders = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) { if (!['node_modules', '.next', 'ui-kit'].includes(name)) walk(path); continue }
      if (!/\.(ts|tsx)$/.test(name) || path.endsWith(join('lib', 'clipboard.ts'))) continue
      if (/navigator\.clipboard\.writeText/.test(readFileSync(path, 'utf8'))) offenders.push(path)
    }
  }
  for (const dir of ['app', 'components', 'lib']) walk(new URL(`../../${dir}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  assert.deepEqual(offenders, [])
})
