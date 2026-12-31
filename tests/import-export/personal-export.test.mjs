// V2.2.5 (FT-0250): the three files of a member's own export, and what its address answers before it reads anything.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'

const state = globalThis.personalExport = {}
registerHooks({ resolve: (specifier, context, next) => stubResolution({
  'server-only': '',
  '@/lib/accounts/export.server': 'export const exportingMember = async () => ({ supabase: globalThis.personalExport.db, user: globalThis.personalExport.user })',
  '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.personalExport.demo === true',
  'next/headers': `export const headers = async () => new Headers(globalThis.personalExport.page ? { 'x-show-tracker-member': globalThis.personalExport.page } : {})`,
  '@/lib/auth/refusal': 'export const signInNotChecked = () => null',
  '@/lib/journal/server/photos.server': 'export const photoAddresses = async (db, files, seconds) => { globalThis.personalExport.seconds = seconds; return new Map(files.filter((f) => f !== "lost").map((f) => [f, `https://store.test/${f}`])) }',
  '@/lib/personal-export/read.server': 'export const readPersonalExport = async (db, userId) => { globalThis.personalExport.read.push(userId); if (globalThis.personalExport.broken) throw new Error("secret note"); return globalThis.personalExport.data }',
}, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context) })
const { writePersonalExport } = await import('../../lib/personal-export/file.ts')
const { POST } = await import('../../app/api/profile/export/route.ts')
const { photoFiles } = await import('../../lib/personal-export/photos.ts')
const { readTransferFile } = await import('../../lib/data-transfer/file.ts')
const { readCsv } = await import('../../lib/data-transfer/csv.ts')

const data = {
  member: 'Ada & Co', at: new Date('2026-12-27T03:00:00Z'),
  sections: [
    { title: 'Profile', tables: [{ key: 'profile', title: 'Profile', single: true, columns: [{ key: 'name', label: 'Name' }, { key: 'picture', label: 'Picture', kind: 'link' }], rows: [{ name: 'Ada & Co', picture: null }] }] },
    { title: 'Money', tables: [
      { key: 'show_expenses', title: 'Spending', columns: [{ key: 'show_id', label: 'Show id', id: true }, { key: 'show', label: 'Show' }, { key: 'amount', label: 'Amount', kind: 'money' }, { key: 'signed', label: 'Signed' }, { key: 'pictures', label: 'Pictures', kind: 'link' }, { key: 'note', label: 'Note' }],
        rows: [{ show_id: 'abc', show: 'A "loud", night', amount: 1250, signed: true, pictures: ['https://example.test/a.jpg?x=1&y=2', 'javascript:alert(1)'], note: null }] },
      { key: 'goals', title: 'Goals', columns: [{ key: 'goal', label: 'Goal' }], rows: [] },
    ] },
  ],
}

test('JSON has every value with its ids, and the administrator’s import refuses the file', () => {
  const { name, type, body } = writePersonalExport(data, 'json')
  const file = JSON.parse(body)
  assert.equal(name, 'show-tracker-my-data-2026-12-26.json') // the day in the show zone
  assert.match(type, /^application\/json/)
  assert.deepEqual(file.show_tracker_personal_export, { version: 4, exported_at: '2026-12-27T03:00:00.000Z' })
  assert.deepEqual(file.profile, { name: 'Ada & Co', picture: null })
  assert.equal(file.show_expenses[0].amount, 12.5)
  assert.equal(file.show_expenses[0].show_id, 'abc')
  assert.deepEqual(file.goals, [])
  const refused = readTransferFile(body)
  assert.equal(refused.ok, false)
  assert.equal(refused.problem, 'personal')
})

test('the page escapes texts, links only web addresses, runs nothing and leaves empty columns out', () => {
  const { body } = writePersonalExport(data, 'page')
  assert.match(body, /<h1>Ada &amp; Co<\/h1>/)
  assert.match(body, /href="https:\/\/example\.test\/a\.jpg\?x=1&amp;y=2"/)
  assert.doesNotMatch(body, /href="javascript/)
  assert.doesNotMatch(body, /<script|<img|Show id|>Note</)
  assert.match(body, /Nothing here\./)
})

test('the spreadsheets are one CSV for each list, in a ZIP', () => {
  const { name, body } = writePersonalExport(data, 'spreadsheets')
  assert.match(name, /\.zip$/)
  const text = new TextDecoder().decode(body)
  for (const file of ['profile.csv', 'show-expenses.csv', 'goals.csv']) assert.ok(text.includes(file), file)
  const [header, row] = readCsv(text.slice(text.indexOf('Show,Amount'), text.indexOf('\r\n', text.indexOf('"A ""loud""')) + 2))
  assert.deepEqual(header.cells, ['Show', 'Amount', 'Signed', 'Pictures', 'Note'])
  assert.deepEqual(row.cells.slice(0, 3), ['A "loud", night', '12.50', 'Yes'])
})

const ask = async ({ body = { format: 'json' }, user = { id: 'me' }, signedIn = 5, wait = 0, limitError = null, ...more } = {}) => {
  Object.assign(state, { demo: false, broken: false, read: [], limits: 0, data, user, page: 'me', ...more })
  state.db = {
    from: more.from,
    auth: { getClaims: async () => ({ data: { claims: { amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - signedIn * 60 }] } } }) },
    rpc: async (name, args) => { assert.equal(name, 'begin_personal_export'); assert.equal(args, undefined); state.limits += 1; return { data: limitError ? null : wait, error: limitError } },
  }
  const response = await POST(new Request('http://localhost/api/profile/export', { method: 'POST', body: JSON.stringify(body) }))
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  return response
}

test('a member gets their own file, from the session and never from the request', async () => {
  const response = await ask()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="show-tracker-my-data-2026-12-26.json"')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(state.read, ['me'])
  assert.equal((await ask({ body: { format: 'json', user_id: 'someone-else' } })).status, 400)
  assert.equal((await ask({ body: { format: 'pdf' } })).status, 400)
  assert.deepEqual([state.read.length, state.limits], [0, 0])
})

test('signed out, signed in long ago, too often or without an answer about it: nothing is read', async () => {
  assert.equal((await ask({ user: null })).status, 401)
  const old = await ask({ signedIn: 31 })
  assert.deepEqual([old.status, (await old.json()).signInAgain, state.limits], [403, true, 0])
  const often = await ask({ wait: 61 })
  assert.equal(often.status, 429)
  assert.match((await often.json()).error, /in 2 minutes/)
  assert.equal((await ask({ limitError: { message: 'x' } })).status, 503)
  // Signed in a moment ago, but the page is the last member's or says nothing (DR-554).
  for (const page of ['somebody-else', null]) assert.equal((await ask({ page })).status, 409)
  assert.deepEqual([state.read, state.limits], [[], 0])
  assert.equal((await ask({ signedIn: 500, demo: true })).status, 200)
})

test('the photos on the cards: the member’s own, by night, without previews and photos of no card, under addresses that end soon', async () => {
  const rows = {
    journal_cards: [{ id: 'b', facts: { showName: 'Déjà Vu', day: '2026-05-02' } }, { id: 'a', facts: { showName: 'Déjà Vu', day: '2026-05-02' } }, { id: 'c', facts: { showName: 'Early', day: '2025-01-01' } }],
    journal_photos: [{ id: '1', card_id: 'b', kind: 'photo', file: 'f1', bytes: 5 }, { id: '2', card_id: 'b', kind: 'preview', file: 'f2', bytes: 5 }, { id: '3', card_id: 'a', kind: 'photo', file: 'f3', bytes: 5 },
      { id: '4', card_id: null, kind: 'photo', file: 'f4', bytes: 5 }, { id: '5', card_id: 'c', kind: 'photo', file: 'f5', bytes: 5 }, { id: '6', card_id: 'c', kind: 'photo', file: 'lost', bytes: 5 }],
  }
  const asked = [], from = (table) => {
    const query = { select: () => query, eq: (column, value) => { asked.push([table, column, value]); return query }, order: () => query, range: () => query, overrideTypes: async () => ({ data: rows[table].map((row) => ({ ...row, facts: row.facts })), count: rows[table].length, error: null }) }
    return query
  }
  const response = await ask({ body: { format: 'photos' }, from })
  assert.equal(response.status, 200)
  const { photos, missing } = await response.json()
  assert.deepEqual(photos.map(({ path, url }) => [path, url]), [['early-2025-01-01/photo-1.jpg', 'https://store.test/f5'], ['deja-vu-2026-05-02/photo-1.jpg', 'https://store.test/f1'], ['deja-vu-2026-05-02-2/photo-1.jpg', 'https://store.test/f3']])
  assert.equal(missing, 1)
  assert.deepEqual(asked, [['journal_cards', 'user_id', 'me'], ['journal_photos', 'user_id', 'me']])
  assert.equal(state.seconds, 900)
  assert.equal(state.limits, 1)
  assert.equal((await ask({ body: { format: 'photos' }, from, signedIn: 31 })).status, 403)
})

test('many photos become several files, each within the limit, with every photo once and in order', () => {
  const photos = [40, 30, 30, 90, 10].map((bytes, at) => ({ path: `${at}`, url: '', bytes }))
  assert.deepEqual(photoFiles(photos, 80).map((file) => file.map(({ path }) => path)), [['0', '1'], ['2'], ['3'], ['4']])
  assert.deepEqual(photoFiles([]), [])
})

test('a section that cannot be read gives no file and no private text in the answer or the log', async () => {
  const said = []
  const log = console.error
  console.error = (...parts) => said.push(JSON.stringify(parts))
  try {
    const response = await ask({ broken: true })
    assert.equal(response.status, 500)
    assert.doesNotMatch(await response.text(), /secret/)
    assert.doesNotMatch(said.join(), /secret note/)
  } finally { console.error = log }
})
