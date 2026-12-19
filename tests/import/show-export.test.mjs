// FT-0325: one show exported as the file the Bulk Importer reads, with no member data.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { buildShowExport, posterReference, showExportFileName } = await import('../../lib/show-import/export.ts')
const { parseManifest } = await import('../../lib/show-import/contract.ts')

const show = { id: 'x', title: 'Tiësto: Prismatic', date_time: '2026-12-20T01:30:00Z', city: 'Boston', venue: 'Harbor Hall', ticket_url: 'https://tickets.example/e', ticket_provider: 'ticketmaster', notes: 'All ages', poster_url: 'https://store.example/posters/abc.PNG?v=1' }
const lineup = [
  { billed_name: 'Headline', billing: 'Headliner', artist: { artist_name: 'Headline', spotify_id: '0123456789ABCDEFGHIJkl', disambiguation: null } },
  { billed_name: 'Opener Live', billing: 'Support', artist: { artist_name: 'Opener', spotify_id: null, disambiguation: 'UK' } },
  { billed_name: 'Home Act', billing: 'Local', artist: null },
]

test('the export is a valid import package that carries the show, venue, lineup, group and poster reference', () => {
  const manifest = buildShowExport({ show, venue: { name: 'Harbor Hall', city: 'Boston', address: '1 Pier Rd' }, lineup, group: { name: 'Prismatic Tour', type: 'tour', description: null } })
  assert.ok(manifest)
  assert.equal(parseManifest(JSON.stringify(manifest)).ok, true, 'the importer accepts it')
  const [one] = manifest.shows
  assert.equal(one.date, '2026-12-19', 'the Boston date, not the UTC one')
  assert.equal(one.time, '20:30')
  assert.equal(one.poster, 'posters/tiesto-prismatic.png')
  assert.deepEqual(one.lineup.map((entry) => entry.billing), ['headliner', 'support', 'local'])
  assert.equal(one.lineup[1].billed_name, 'Opener Live')
  assert.equal(manifest.venues[0].address, '1 Pier Rd')
  assert.equal(manifest.artists[0].spotify_id, '0123456789ABCDEFGHIJkl')
  assert.equal(manifest.groups[0].type, 'tour')
  assert.equal(one.group, 'group-1')
})

test('a show with no venue record, no group and no poster still exports', () => {
  const manifest = buildShowExport({ show: { ...show, poster_url: null, ticket_url: null, ticket_provider: null, notes: null }, venue: null, lineup: [], group: null })
  assert.equal(manifest.venues[0].name, 'Harbor Hall')
  assert.equal(manifest.groups, undefined)
  assert.equal(manifest.shows[0].poster, undefined)
})

test('a lineup beyond the importer limit is cut and flagged for review', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ billed_name: `Act ${i}`, billing: 'Support', artist: null }))
  const manifest = buildShowExport({ show, venue: null, lineup: many, group: null })
  assert.equal(manifest.shows[0].lineup.length, 50)
  assert.match(manifest.shows[0].review_flags[0], /60 acts/)
})

test('file and poster names are safe, and the route reads no member data', () => {
  assert.equal(showExportFileName('A/B: "C"?'), 'show-a-b-c.json')
  assert.equal(posterReference('x', 'https://s.example/p/file.gif'), null)
  const route = readFileSync(new URL('../../app/api/shows/[id]/export/route.ts', import.meta.url), 'utf8')
  assert.match(route, /importAdminSession\(\)/)
  for (const table of ['rsvps', 'profiles', 'expenses', 'show_costs', 'ticket', 'attendance', 'guests']) assert.doesNotMatch(route.replace(/ticket_(url|provider)/g, ''), new RegExp(`from\\('${table}`), table)
})
